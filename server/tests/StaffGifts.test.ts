import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVERYONE_CONFIRMATION, STAFF_SENDER_NAME } from '@idle-party-rpg/shared';
import { GiftService } from '../src/staff/GiftService.js';
import type { GiftBatch } from '../src/staff/GiftService.js';
import { PREVIEW_TTL_MS } from '../src/staff/StaffPreviews.js';
import { StaffWorld, memoryLog } from './staffFixture.js';

const BOSS = { email: 'boss@x.test', label: 'Boss' };
const EVERYONE = { kind: 'everyone' };
const GIFT = { itemId: 'gem', quantity: 2, gold: 50, message: 'Sorry about\nyesterday\u202e' };

describe('staff gifts', () => {
  let world: StaffWorld;
  let log: ReturnType<typeof memoryLog<GiftBatch>>;
  let gifts: GiftService;
  let now: number;

  const newService = async () => {
    gifts = new GiftService({ playerManager: () => world.pm, contentStore: () => world.content, audiences: world.audiences, store: log, now: () => now });
    await gifts.load();
  };
  const restart = async () => {
    await world.boot();
    await newService();
  };
  const sendToAll = (contents: object = GIFT) => gifts.send(BOSS, gifts.preview(BOSS, EVERYONE, contents).previewId, EVERYONE_CONFIRMATION);
  const mailbox = (username: string) => world.pm.mailboxes.getMailbox(username);

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    now = Date.now();
    world = new StaffWorld();
    log = memoryLog<GiftBatch>();
    await world.boot();
    await world.join('Anna');
    await world.join('Bert', { className: 'Mage' });
    await world.pm.saveAll(world.playerStore);
    await newService();
  });
  afterEach(() => vi.restoreAllMocks());

  it('previews who gets it without sending anything', async () => {
    await world.join('Banned');
    world.accounts.Banned.deactivated = true;
    world.accounts.Newbie = { username: 'Newbie', email: 'newbie@x.test' };

    expect(gifts.preview(BOSS, EVERYONE, GIFT)).toMatchObject({
      count: 2, sample: ['Anna', 'Bert'], audienceLabel: 'Everyone', itemName: 'Gem', confirmation: EVERYONE_CONFIRMATION,
      contents: { itemId: 'gem', quantity: 2, gold: 50, message: 'Sorry about yesterday' },
    });
    expect(gifts.preview(BOSS, { kind: 'players', usernames: ['anna', 'Nobody', 'Banned', 'Newbie'] }, GIFT)).toMatchObject({
      count: 1, sample: ['Anna'], unknownNames: ['Nobody'], unreachableNames: ['Banned', 'Newbie'],
    });
    expect(mailbox('Anna')).toEqual([]);
    expect(log.saved).toEqual([]);
  });

  it('gives out no rune, which would lead nowhere', () => {
    expect(() => gifts.preview(BOSS, EVERYONE, { itemId: 'rune', quantity: 1 })).toThrow(/only leads somewhere once a player has crafted it/);
    expect(world.audiences.options().items.map(item => item.id)).toEqual(['gem']);
  });

  it('delivers, records who sent it, and hands over the item and the gold', async () => {
    const goldBefore = world.held('Anna').gold;
    expect(await sendToAll()).toMatchObject({ by: 'Boss', status: 'sent', sentCount: 2, recipientCount: 2 });
    expect(mailbox('Anna')).toMatchObject([{ fromUsername: STAFF_SENDER_NAME, itemId: 'gem', quantity: 2, gold: 50, message: 'Sorry about yesterday' }]);
    expect(log.saved).toMatchObject([{ by: 'Boss', audience: EVERYONE, recipients: ['Anna', 'Bert'], status: 'sent' }]);
    expect(gifts.list()[0]).not.toHaveProperty('recipients');

    expect(world.pm.acceptGift('Anna', mailbox('Anna')[0].id)).toBeNull();
    expect(world.held('Anna')).toEqual({ gems: 2, gold: goldBefore + 50 });
    expect(mailbox('Anna')).toEqual([]);
  });

  it('needs the typed words for everyone, also when the filter or the names cover everyone', async () => {
    for (const audience of [EVERYONE, { kind: 'filter', minLevel: 1 }, { kind: 'players', usernames: ['Anna', 'Bert'] }]) {
      const { previewId } = gifts.preview(BOSS, audience, GIFT);
      await expect(gifts.send(BOSS, previewId, undefined)).rejects.toThrow(EVERYONE_CONFIRMATION);
      await expect(gifts.send(BOSS, previewId, 'send to everyone')).rejects.toThrow(EVERYONE_CONFIRMATION);
    }
    expect(log.saved).toEqual([]);
    const { previewId } = gifts.preview(BOSS, { kind: 'filter', classNames: ['Mage'] }, GIFT);
    expect(await gifts.send(BOSS, previewId, undefined)).toMatchObject({ sentCount: 1 });
    expect(mailbox('Anna')).toEqual([]);
  });

  it('sends a preview once, however often it is asked for', async () => {
    const { previewId } = gifts.preview(BOSS, EVERYONE, GIFT);
    await Promise.all([gifts.send(BOSS, previewId, EVERYONE_CONFIRMATION), gifts.send(BOSS, previewId, EVERYONE_CONFIRMATION)]);
    world.pm.acceptGift('Anna', mailbox('Anna')[0].id);
    await gifts.send(BOSS, previewId, EVERYONE_CONFIRMATION);
    await gifts.continue(previewId);
    expect(mailbox('Anna')).toEqual([]);
    expect(mailbox('Bert')).toHaveLength(1);
    expect(log.saved).toHaveLength(1);
  });

  it('refuses a preview that is old, someone else\'s or lost in a restart', async () => {
    const { previewId } = gifts.preview(BOSS, EVERYONE, GIFT);
    await expect(gifts.send({ email: 'other@x.test', label: 'Other' }, previewId, EVERYONE_CONFIRMATION)).rejects.toThrow('too old');
    now += PREVIEW_TTL_MS;
    await expect(gifts.send(BOSS, previewId, EVERYONE_CONFIRMATION)).rejects.toThrow('too old');
    const lost = gifts.preview(BOSS, EVERYONE, GIFT).previewId;
    await restart();
    await expect(gifts.send(BOSS, lost, EVERYONE_CONFIRMATION)).rejects.toThrow('too old');
  });

  it('sends nothing when the send can\'t be recorded', async () => {
    vi.spyOn(log, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(sendToAll()).rejects.toThrow('disk full');
    expect(mailbox('Anna')).toEqual([]);
    expect(world.mailboxFile.size).toBe(0);
    expect(gifts.list()).toEqual([]);
  });

  it('continues a send that stopped before the mailboxes were written', async () => {
    vi.spyOn(world.mailboxStore, 'save').mockRejectedValueOnce(new Error('killed'));
    await expect(sendToAll()).rejects.toThrow('killed');
    expect(mailbox('Anna')).toEqual([]);

    await restart();
    const [{ id, status }] = gifts.list();
    expect(status).toBe('sending');
    world.accounts.Bert.deactivated = true;
    expect(await gifts.continue(id)).toMatchObject({ status: 'sent', sentCount: 1 });
    await gifts.continue(id);
    expect(mailbox('Anna')).toHaveLength(1);
    expect(mailbox('Bert')).toEqual([]);
  });

  it('won\'t continue a send whose item has left the game', async () => {
    vi.spyOn(world.mailboxStore, 'save').mockRejectedValueOnce(new Error('killed'));
    await expect(sendToAll()).rejects.toThrow('killed');
    const [{ id }] = gifts.list();
    vi.spyOn(world.content, 'getItem').mockReturnValue(undefined);
    await expect(gifts.continue(id)).rejects.toThrow('not in the live game');
    expect(mailbox('Anna')).toEqual([]);
    expect(gifts.list()[0].status).toBe('sending');
  });

  it('never sends twice when it stopped between the mailboxes and the record', async () => {
    const save = log.save;
    vi.spyOn(log, 'save').mockImplementationOnce(save).mockRejectedValueOnce(new Error('killed'));
    await expect(sendToAll()).rejects.toThrow('killed');
    expect(mailbox('Anna')).toEqual([]);
    expect(world.mailboxFile.get('Anna')).toHaveLength(1);

    await restart();
    const [{ id, status }] = gifts.list();
    expect(status).toBe('sent');
    expect(log.saved[0].status).toBe('sent');
    world.pm.acceptGift('Anna', mailbox('Anna')[0].id);
    await gifts.continue(id);
    expect(mailbox('Anna')).toEqual([]);
    expect(world.held('Anna').gems).toBe(2);
  });

  it('can be continued without a restart after the record failed', async () => {
    const save = log.save;
    vi.spyOn(log, 'save').mockImplementationOnce(save).mockRejectedValueOnce(new Error('disk full'));
    await expect(sendToAll()).rejects.toThrow('disk full');
    await world.pm.saveAll(world.playerStore);
    await gifts.continue(gifts.list()[0].id);
    expect(mailbox('Anna')).toHaveLength(1);
    expect(world.mailboxFile.get('Anna')).toHaveLength(1);
  });

  it('does not hand a gift over again when the server dies between the players and the mailbox file', async () => {
    await sendToAll();
    await world.pm.saveAll(world.playerStore);
    world.pm.acceptGift('Anna', mailbox('Anna')[0].id);
    const save = world.mailboxStore.save;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(world.mailboxStore, 'save').mockImplementationOnce(save).mockRejectedValueOnce(new Error('killed'));
    await world.pm.saveAll(world.playerStore);
    expect(world.mailboxFile.get('Anna')).toHaveLength(1);
    expect(world.saves.get('Anna')?.claimedGiftIds).toHaveLength(1);

    await restart();
    expect(mailbox('Anna')).toEqual([]);
    expect(world.held('Anna').gems).toBe(2);
    await world.pm.saveAll(world.playerStore);
    await world.pm.saveAll(world.playerStore);
    expect(world.saves.get('Anna')?.claimedGiftIds).toBeUndefined();
  });

  it('keeps a full bag or a missing character from losing the gift', async () => {
    await sendToAll({ itemId: 'gem', quantity: 99, gold: 5 });
    const session = world.pm.getSessionByUsername('Anna')!;
    const { gold } = world.held('Anna');
    session.addToInventory('gem', 1);
    expect(world.pm.acceptGift('Anna', mailbox('Anna')[0].id)).toContain('Inventory full');
    expect(world.held('Anna').gold).toBe(gold);

    await sendToAll({ gold: 5 });
    (world.pm.getSessionByUsername('Bert') as unknown as { character: null }).character = null;
    expect(world.pm.acceptGift('Bert', mailbox('Bert')[1].id)).toContain('Choose a class');
    expect(mailbox('Bert')).toHaveLength(2);
  });

  it('throws a declined staff gift away, and sends a player\'s gold back', async () => {
    await sendToAll();
    expect(world.pm.denyGift('Anna', mailbox('Anna')[0].id)).toBeNull();
    expect(mailbox('Anna')).toEqual([]);

    const { id } = world.pm.mailboxes.addContents('Anna', 'Bert', { gold: 7, message: 'hi' });
    const before = mailbox('Bert').length;
    expect(world.pm.denyGift('Anna', id)).toBeNull();
    expect(mailbox('Bert').slice(before)).toEqual([{ id: expect.any(String), fromUsername: 'Anna', gold: 7, sentAt: expect.any(Number), returned: true }]);
  });

  it.each([
    [{}, 'item or some gold'],
    [{ itemId: 'nope', quantity: 1 }, 'not in the live game'],
    [{ itemId: 'gem' }, 'quantity'],
    [{ itemId: 'gem', quantity: 100 }, 'quantity'],
    [{ itemId: 'gem', quantity: 1.5 }, 'quantity'],
    [{ gold: -5 }, 'Gold'],
    [{ gold: 1_000_001 }, 'Gold'],
    [{ gold: '5' }, 'Gold'],
    [{ gold: 5, message: 'x'.repeat(201) }, 'message'],
    [{ gold: 5, xp: 1 }, 'Unknown gift field'],
  ])('refuses %j', (contents, reason) => {
    expect(() => gifts.preview(BOSS, EVERYONE, contents)).toThrow(reason);
  });
});

describe('staff audiences', () => {
  let world: StaffWorld;
  const names = (audience: Parameters<StaffWorld['audiences']['resolve']>[0]) => world.audiences.resolve(audience).usernames;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    world = new StaffWorld();
    await world.boot();
    await world.join('Anna', { level: 5 });
    await world.join('Bert', { className: 'Mage', level: 20, lastActiveAt: '2020-01-01T00:00:00.000Z' });
    await world.join('Cleo', { className: 'Mage', level: 30, lastActiveAt: '2020-01-01T00:00:00.000Z', stayOnline: true });
  });
  afterEach(() => vi.restoreAllMocks());

  it('matches every filter given', () => {
    expect(names({ kind: 'filter', classNames: ['Mage'] })).toEqual(['Bert', 'Cleo']);
    expect(names({ kind: 'filter', classNames: ['Mage'], maxLevel: 20 })).toEqual(['Bert']);
    expect(names({ kind: 'filter', minLevel: 20 })).toEqual(['Bert', 'Cleo']);
    expect(names({ kind: 'filter', activeDays: 7 })).toEqual(['Anna', 'Cleo']);
    expect(names({ kind: 'filter', zoneId: 'start' })).toEqual(['Anna', 'Bert', 'Cleo']);
    expect(world.audiences.resolve({ kind: 'filter', classNames: ['Mage'], minLevel: 3, zoneId: 'start' }).label).toBe('Mage, level 3 and up, in Start Vale');
  });

  it('matches a guild\'s members, and refuses a guild or zone that is gone', () => {
    vi.spyOn(world.pm.guilds, 'getGuild').mockImplementation(id => (id === 'g1' ? { info: { name: 'Lanterns' }, members: [{ username: 'Bert' }] } as never : undefined));
    expect(world.audiences.resolve({ kind: 'filter', guildId: 'g1' })).toMatchObject({ usernames: ['Bert'], label: 'guild Lanterns', isEveryone: false });
    expect(() => names({ kind: 'filter', guildId: 'g2' })).toThrow('guild');
    expect(() => names({ kind: 'filter', zoneId: 'gone' })).toThrow('zone');
  });
});
