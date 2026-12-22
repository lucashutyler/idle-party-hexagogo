import express from 'express';
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GIFT_CODE_USES_SHOWN, MAX_GIFT_CODE_MS, STAFF_SENDER_NAME, normalizeGiftCode } from '@idle-party-rpg/shared';
import { GiftCodeService } from '../src/staff/GiftCodeService.js';
import type { GiftCodeSet } from '../src/staff/GiftCodeService.js';
import { JsonlGiftCodeUseStore } from '../src/staff/GiftCodeUseStore.js';
import type { GiftCodeUse } from '../src/staff/GiftCodeUseStore.js';
import { TRIES_PER_ACCOUNT, TRIES_PER_IP, createGiftCodeRoutes } from '../src/staff/giftCodeRoutes.js';
import { StaffWorld, memoryLog, memoryUses } from './staffFixture.js';

const BOSS = { email: 'boss@x.test', label: 'Boss' };
const DAY = 24 * 60 * 60_000;

let world: StaffWorld;
let log: ReturnType<typeof memoryLog<GiftCodeSet>>;
let uses: ReturnType<typeof memoryUses>;
let codes: GiftCodeService;
let now: number;

const newService = async () => {
  codes = new GiftCodeService({
    playerManager: () => world.pm, contentStore: () => world.content, accountStore: world.accountStore, audiences: world.audiences, store: log, useStore: uses, now: () => now,
  });
  await codes.load();
};
const restart = async () => {
  await world.boot();
  await newService();
};
const shared = (over: object = {}) => codes.create(BOSS, {
  label: 'Party', kind: 'shared', code: 'Summer-Party', uses: 5, contents: { itemId: 'gem', quantity: 2, gold: 50 }, expiresAt: now + DAY, ...over,
});
const batch = (count: number) => codes.create(BOSS, { label: 'Prizes', kind: 'batch', count, contents: { gold: 5 }, expiresAt: now + DAY });
const mailbox = (username: string) => world.pm.mailboxes.getMailbox(username);

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  now = Date.now();
  world = new StaffWorld();
  log = memoryLog<GiftCodeSet>();
  uses = memoryUses();
  await world.boot();
  await world.join('Anna');
  await world.join('Bert', { className: 'Mage' });
  await world.pm.saveAll(world.playerStore);
  await newService();
});
afterEach(() => vi.restoreAllMocks());

describe('redeeming a gift code', () => {
  it('puts the gift in the mailbox once per account, however the code is typed', async () => {
    await shared();
    const goldBefore = world.held('Anna').gold;
    expect(await codes.redeem('Anna', ' summer party ')).toEqual({ contents: { itemId: 'gem', quantity: 2, gold: 50 }, itemName: 'Gem' });
    expect(mailbox('Anna')).toMatchObject([{ fromUsername: STAFF_SENDER_NAME, itemId: 'gem', quantity: 2, gold: 50 }]);
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('already used this gift');

    expect(world.pm.acceptGift('Anna', mailbox('Anna')[0].id)).toBeNull();
    expect(world.held('Anna')).toEqual({ gems: 2, gold: goldBefore + 50 });
    await expect(codes.redeem('Anna', 'SUMMER-PARTY')).rejects.toThrow('already used this gift');
    await codes.redeem('Bert', 'Summer–Party');
    expect(codes.list()[0]).toMatchObject({ status: 'on', uses: [{ username: 'Bert' }, { username: 'Anna' }] });
  });

  it('refuses codes that are unknown, early, over or turned off', async () => {
    await expect(codes.redeem('Anna', 'NOTHING1')).rejects.toThrow('isn\'t valid');
    const { id } = await shared({ startsAt: now + 1000 });
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('isn\'t valid');
    now += DAY;
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('has expired');
    now -= DAY / 2;
    expect(await codes.turnOff(BOSS, id)).toMatchObject({ status: 'off', offBy: 'Boss' });
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('isn\'t valid');
    await expect(codes.turnOff(BOSS, 'nope')).rejects.toThrow('not in the list');
    expect(mailbox('Anna')).toEqual([]);
  });

  it('gives the last use to one of two players who ask at once', async () => {
    await shared({ uses: 1 });
    const results = await Promise.allSettled([codes.redeem('Anna', 'SUMMERPARTY'), codes.redeem('Bert', 'SUMMERPARTY')]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain('used up');
    expect(codes.list()[0].status).toBe('used_up');
    expect(mailbox('Bert')).toEqual([]);
  });

  it('gives one gift for a double tap, and one code of a batch to each account', async () => {
    const { codes: [first, second] } = await batch(2);
    const results = await Promise.allSettled([codes.redeem('Anna', first), codes.redeem('Anna', first), codes.redeem('Anna', second)]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    await expect(codes.redeem('Bert', first)).rejects.toThrow('used up');
    await codes.redeem('Bert', second);
    expect(mailbox('Anna')).toHaveLength(1);
    expect(mailbox('Bert')).toHaveLength(1);
  });

  it('needs a character and an item that is still in the game, and uses nothing up', async () => {
    await shared();
    world.accounts.Newbie = { username: 'Newbie', email: 'newbie@x.test' };
    await expect(codes.redeem('Newbie', 'SUMMERPARTY')).rejects.toThrow('Choose a class first');
    const getItem = vi.spyOn(world.content, 'getItem').mockReturnValue(undefined);
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('can\'t be delivered right now');
    getItem.mockRestore();
    expect(codes.list()[0].uses).toEqual([]);
    await codes.redeem('Anna', 'SUMMERPARTY');
  });

  it('stays used after a master reset, which keeps the unopened gift', async () => {
    await shared();
    await codes.redeem('Anna', 'SUMMERPARTY');
    world.pm.mailboxes.dropPlayerGifts();
    expect(mailbox('Anna')).toHaveLength(1);
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('already used');
  });

  it('knows an account by its email and shows its new name', async () => {
    await shared();
    await codes.redeem('Anna', 'SUMMERPARTY');
    world.accounts.Annie = { ...world.accounts.Anna, username: 'Annie' };
    delete world.accounts.Anna;
    world.pm.renamePlayer('Anna', 'Annie');
    await expect(codes.redeem('Annie', 'SUMMERPARTY')).rejects.toThrow('already used');
    expect(codes.list()[0].uses).toMatchObject([{ username: 'Annie' }]);
    expect(JSON.stringify(codes.list())).not.toContain('@');
  });
});

describe('a gift code when something fails', () => {
  it('uses nothing up when the use can\'t be written down', async () => {
    await shared({ uses: 1 });
    vi.spyOn(uses, 'append').mockRejectedValueOnce(new Error('disk full'));
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('disk full');
    expect(mailbox('Anna')).toEqual([]);
    await codes.redeem('Bert', 'SUMMERPARTY');
  });

  it('keeps the use for the same player when the mailbox can\'t be written, and frees it at a restart', async () => {
    await shared({ uses: 1 });
    vi.spyOn(world.mailboxStore, 'save').mockRejectedValue(new Error('disk full'));
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('disk full');
    await expect(codes.redeem('Bert', 'SUMMERPARTY')).rejects.toThrow('used up');
    vi.mocked(world.mailboxStore.save).mockRestore();
    const saved = structuredClone(uses.lines);
    await codes.redeem('Anna', 'SUMMERPARTY');
    expect(mailbox('Anna')).toHaveLength(1);

    uses.lines = saved;
    world.mailboxFile = new Map();
    await restart();
    expect(uses.lines).toEqual([]);
    await codes.redeem('Bert', 'SUMMERPARTY');
  });

  it('never pays twice when it stopped between the mailbox and the record', async () => {
    const { codes: [first, second] } = await batch(2);
    const append = uses.append;
    vi.spyOn(uses, 'append').mockImplementationOnce(append).mockRejectedValueOnce(new Error('killed'));
    await expect(codes.redeem('Anna', first)).rejects.toThrow('killed');
    expect(mailbox('Anna')).toEqual([]);
    expect(world.mailboxFile.get('Anna')).toHaveLength(1);

    await restart();
    expect(mailbox('Anna')).toHaveLength(1);
    expect(uses.lines).toMatchObject([{ username: 'Anna', code: first }]);
    expect(uses.lines[0]).not.toHaveProperty('pending');
    await expect(codes.redeem('Anna', second)).rejects.toThrow('already used');
    await expect(codes.redeem('Bert', first)).rejects.toThrow('used up');
  });

  it('sends the same gift once when the player asks again without a restart', async () => {
    const { codes: [first, second] } = await batch(2);
    const append = uses.append;
    vi.spyOn(uses, 'append').mockImplementationOnce(append).mockRejectedValueOnce(new Error('disk full'));
    await expect(codes.redeem('Anna', first)).rejects.toThrow('disk full');
    await codes.redeem('Anna', second);
    expect(mailbox('Anna')).toHaveLength(1);
    expect(world.mailboxFile.get('Anna')).toHaveLength(1);
    await codes.redeem('Bert', second);
  });

  it.each([
    ['turned off', async (id: string) => { await codes.turnOff(BOSS, id); }, 'isn\'t valid'],
    ['past its end', async () => { now += 2 * DAY; }, 'has expired'],
  ])('still sends an unfinished gift when the code is %s before the player asks again', async (_name, end, refusal) => {
    const { id } = await shared();
    const append = uses.append;
    vi.spyOn(uses, 'append').mockImplementationOnce(append).mockRejectedValueOnce(new Error('disk full'));
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('disk full');
    await end(id);
    await world.pm.saveMailboxes();
    expect(world.mailboxFile.get('Anna')).toBeUndefined();

    await expect(codes.redeem('Bert', 'SUMMERPARTY')).rejects.toThrow(refusal);
    await codes.redeem('Anna', 'SUMMERPARTY');
    expect(mailbox('Anna')).toHaveLength(1);
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow(refusal);
    expect(codes.list()[0].useCount).toBe(1);
  });

  it('tells everyone in a batch that failed, and lets each try again', async () => {
    await shared({ uses: 2 });
    vi.spyOn(world.mailboxStore, 'save').mockRejectedValueOnce(new Error('disk full'));
    const both = () => Promise.allSettled([codes.redeem('Anna', 'SUMMERPARTY'), codes.redeem('Bert', 'SUMMERPARTY')]);
    expect((await both()).map(r => r.status)).toEqual(['rejected', 'rejected']);
    expect((await both()).map(r => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect([mailbox('Anna').length, mailbox('Bert').length]).toEqual([1, 1]);
  });
});

describe('a popular gift code', () => {
  const crowd = async (size: number) => {
    const names = Array.from({ length: size }, (_, i) => `Guest${i}`);
    for (const name of names) await world.join(name);
    return names;
  };

  it('serves a crowd in a few writes and never writes the sets again', async () => {
    const names = await crowd(150);
    await shared({ uses: 149 });
    const sets = vi.spyOn(log, 'save');
    const mailboxes = vi.spyOn(world.mailboxStore, 'save');
    const results = await Promise.allSettled(names.map(name => codes.redeem(name, 'SUMMERPARTY')));
    expect(results.map(r => r.status)).toEqual([...Array(149).fill('fulfilled'), 'rejected']);
    for (const name of names.slice(0, 149)) expect(mailbox(name)).toHaveLength(1);
    expect(mailboxes).toHaveBeenCalledTimes(2);
    expect(sets).not.toHaveBeenCalled();
  });

  it('refuses a wrong code without waiting for the write that is running', async () => {
    await shared();
    let finish = () => {};
    vi.spyOn(uses, 'append').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = codes.redeem('Anna', 'SUMMERPARTY');
    await vi.waitFor(() => expect(uses.append).toHaveBeenCalled());
    await expect(codes.redeem('Bert', 'NOTHING1')).rejects.toThrow('isn\'t valid');
    finish();
    await first;
  });

  it('lists the newest uses of a shared code, and every use of a batch', async () => {
    const set = await shared({ uses: 1000 });
    const prizes = await batch(300);
    uses.lines = [set, prizes].flatMap(({ id, codes: words }) => Array.from({ length: 250 }, (_, i): GiftCodeUse => (
      { id: `${id}-${i}`, setId: id, email: `u${i}@x.test`, username: `U${i}`, code: words[i] ?? words[0], at: i })));
    await restart();
    const [batchView, sharedView] = codes.list();
    expect(sharedView.useCount).toBe(250);
    expect(sharedView.uses).toHaveLength(GIFT_CODE_USES_SHOWN);
    expect(sharedView.uses[0].username).toBe('U249');
    expect(batchView.uses).toHaveLength(250);
  });
});

describe('the file of gift code uses', () => {
  let dir: string;
  let file: string;
  const use = (id: string, over: Partial<GiftCodeUse> = {}): GiftCodeUse => ({ id, setId: 's', email: `${id}@x.test`, username: 'Zoë', code: 'C', at: 1, ...over });
  const reload = () => new JsonlGiftCodeUseStore(file).load();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gift-code-uses-'));
    file = join(dir, 'staff', 'uses.jsonl');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('starts empty, adds lines and keeps the last one for each use', async () => {
    const store = new JsonlGiftCodeUseStore(file);
    expect(await store.load()).toEqual([]);
    await store.append([use('a', { pending: true }), use('b')]);
    const before = await readFile(file, 'utf-8');
    await store.append([use('a')]);
    expect((await readFile(file, 'utf-8')).startsWith(before)).toBe(true);
    expect(await reload()).toEqual([use('a'), use('b')]);
    await store.save([use('b')]);
    await store.append([use('c')]);
    expect(await reload()).toEqual([use('b'), use('c')]);
  });

  it('writes over a line that was cut off', async () => {
    await new JsonlGiftCodeUseStore(file).append([use('a')]);
    await appendFile(file, '{"id":"b","setId":"s","username":"Zo');
    const store = new JsonlGiftCodeUseStore(file);
    expect(await store.load()).toEqual([use('a')]);
    await store.append([use('c')]);
    expect(await reload()).toEqual([use('a'), use('c')]);
    expect(await readdir(join(dir, 'staff'))).toEqual(['uses.jsonl']);
  });

  it('keeps every readable line of a damaged file, and a copy of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await new JsonlGiftCodeUseStore(file).append([use('a'), use('b')]);
    const damaged = (await readFile(file, 'utf-8')).replace('\n', '\nnot json\n[]\n');
    await writeFile(file, damaged);
    expect(await reload()).toEqual([use('a'), use('b')]);
    const copy = (await readdir(join(dir, 'staff'))).find(name => name.includes('.unreadable-'))!;
    expect(await readFile(join(dir, 'staff', copy), 'utf-8')).toBe(damaged);
    expect(await reload()).toEqual([use('a'), use('b')]);
  });
});

describe('making gift codes', () => {
  it('makes a batch of different, readable codes', async () => {
    const set = await batch(500);
    expect(new Set(set.codes.map(normalizeGiftCode)).size).toBe(500);
    for (const code of set.codes) expect(code).toMatch(/^[A-HJKMNP-TV-Z2-9]{4}(-[A-HJKMNP-TV-Z2-9]{4}){2}$/);
    expect(set).toMatchObject({ usesPerCode: 1, status: 'on', by: 'Boss' });
    expect((await shared({ code: '  ' })).codes[0]).toMatch(/^\w{4}-\w{4}-\w{4}$/);
  });

  it('frees a word for a new set once the old one is over', async () => {
    const { id } = await shared();
    await expect(shared({ code: 'summer party' })).rejects.toThrow('already uses that code');
    await codes.redeem('Anna', 'SUMMERPARTY');
    await codes.turnOff(BOSS, id);
    await shared({ label: 'Again' });
    await codes.redeem('Anna', 'SUMMERPARTY');
    await restart();
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('already used');
    expect(codes.list().map(set => set.label)).toEqual(['Again', 'Party']);
  });

  it('keeps a use that comes in while the set is turned off', async () => {
    const { id } = await shared();
    await Promise.all([codes.redeem('Anna', 'SUMMERPARTY'), codes.turnOff(BOSS, id)]);
    expect(codes.list()[0]).toMatchObject({ status: 'off', uses: [{ username: 'Anna' }] });
  });

  it('is not in the list when it can\'t be saved', async () => {
    vi.spyOn(log, 'save').mockRejectedValueOnce(new Error('disk full'));
    await expect(shared()).rejects.toThrow('disk full');
    await expect(codes.redeem('Anna', 'SUMMERPARTY')).rejects.toThrow('isn\'t valid');
  });

  it.each([
    [{ label: ' ' }, 'name'],
    [{ kind: 'other' }, 'one shared code or many'],
    [{ code: 'SHORT' }, '6 to 24'],
    [{ code: 'A'.repeat(25) }, '6 to 24'],
    [{ code: 'SUMMER!!' }, '6 to 24'],
    [{ uses: undefined }, 'number of uses'],
    [{ uses: 100_001 }, 'number of uses'],
    [{ kind: 'batch', count: 501 }, '1 to 500'],
    [{ expiresAt: undefined }, 'end time'],
    [{ expiresAt: 5 }, 'end time'],
    [{ expiresAt: Date.now() + MAX_GIFT_CODE_MS + DAY }, 'at most a year'],
    [{ startsAt: Date.now() + 2 * DAY }, 'before the end'],
    [{ contents: { itemId: 'gem', quantity: 100 } }, 'quantity'],
    [{ contents: { itemId: 'nope', quantity: 1 } }, 'not in the live game'],
    [{ contents: {} }, 'item or some gold'],
  ])('refuses %j', async (over, reason) => {
    await expect(shared(over)).rejects.toThrow(reason);
    expect(log.saved).toEqual([]);
  });
});

describe('POST /redeem', () => {
  let server: Server;
  const ask = async (username: string | null, body: object, ip = '203.0.113.1') => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/redeem`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(username ? { 'x-user': username } : {}) }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  beforeEach(async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, { session: { username: req.header('x-user') } });
      next();
    });
    app.use(createGiftCodeRoutes(codes, world.accountStore));
    await new Promise<void>(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  });
  afterEach(() => new Promise(resolve => server.close(resolve)));

  it('answers with the gift or the reason, and hides a fault', async () => {
    await shared();
    expect(await ask('Anna', { code: 'summer-party' })).toEqual({ status: 200, body: { contents: { itemId: 'gem', quantity: 2, gold: 50 }, itemName: 'Gem' } });
    expect(await ask('Anna', { code: 'summer-party' })).toEqual({ status: 409, body: { error: 'You already used this gift.' } });
    expect(await ask('Anna', { code: 5 })).toEqual({ status: 400, body: { error: 'That code isn\'t valid.' } });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(uses, 'append').mockRejectedValueOnce(new Error('secret detail'));
    const failed = await ask('Bert', { code: 'summer-party' });
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain('secret');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('summer');
  });

  it('refuses someone signed out or suspended', async () => {
    await shared();
    expect((await ask(null, { code: 'SUMMERPARTY' })).status).toBe(401);
    world.accounts.Anna.deactivated = true;
    expect((await ask('Anna', { code: 'SUMMERPARTY' })).status).toBe(403);
    expect(mailbox('Anna')).toEqual([]);
  });

  it('counts every try against the account and the address', async () => {
    for (let i = 0; i < TRIES_PER_ACCOUNT; i++) expect((await ask('Anna', { code: `WRONG${i}` })).status).toBe(404);
    expect((await ask('Anna', { code: 'WRONG' })).status).toBe(429);
    expect((await ask('Bert', { code: 'WRONG' })).status).toBe(404);

    for (let i = 0; i < 4; i++) await world.join(`Friend${i}`);
    const names = ['Friend0', 'Friend1', 'Friend2'];
    for (let i = 0; i < TRIES_PER_IP; i++) expect((await ask(names[i % 3], { code: 'WRONG' }, '203.0.113.2')).status).toBe(404);
    expect((await ask('Friend3', { code: 'WRONG' }, '203.0.113.2')).status).toBe(429);
    expect((await ask('Friend3', { code: 'WRONG' }, '203.0.113.3')).status).toBe(404);
  });
});
