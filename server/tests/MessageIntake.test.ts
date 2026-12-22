import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { CLIENT_MESSAGE_TYPES, clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { INVALID_MESSAGE_REFUSAL, MessageIntake, TOO_FAST_REFUSAL } from '../src/ws/MessageIntake.js';
import type { IntakeConnection } from '../src/ws/MessageIntake.js';
import { DEFAULT_BUDGET, OVERALL_BUDGET, TYPE_BUDGETS, WsRateLimiter } from '../src/ws/WsRateLimiter.js';

let now: number;
let logged: string[];
let intake: MessageIntake;
let socket: IntakeConnection;

beforeEach(() => {
  now = 0;
  logged = [];
  intake = new MessageIntake(() => now, line => logged.push(line));
  socket = intake.connect('mira');
});

const send = (msg: unknown, on = socket) => on.receive(typeof msg === 'string' ? msg : JSON.stringify(msg));
const accepted = (count: number, msg: unknown, on = socket) => Array.from({ length: count }, () => send(msg, on)).filter(r => r.ok).length;

describe('message shapes', () => {
  it('has one for every type the server handles, and no other', () => {
    const source = readFileSync(fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'utf8');
    const handled = new Set([...source.matchAll(/msg\.type === '([a-z_]+)'/g)].map(match => match[1]));
    expect(CLIENT_MESSAGE_TYPES.filter(type => !handled.has(type))).toEqual([]);
    expect([...handled].filter(type => !CLIENT_MESSAGE_TYPES.includes(type))).toEqual([]);
    expect(Object.keys(TYPE_BUDGETS).filter(type => !handled.has(type))).toEqual([]);
  });

  it('accepts what older tabs send, and fields it does not know', () => {
    const older = [
      { type: 'move', col: 3, row: 4 },
      { type: 'craft_queue', recipeId: 'potion' },
      { type: 'create_guild', name: 'Lanterns' },
      { type: 'hire_henchman', henchmanId: 'squire', replace: true },
      { type: 'confirm_trade', tradeId: 't1' },
      { type: 'set_party_grid_position', position: 4 },
      { type: 'sync_chat' },
      { type: 'run', somethingNew: { deep: [1] } },
    ];
    expect(older.map(clientMessageProblem)).toEqual(older.map(() => null));
  });

  it.each([
    ['no object', '[]'], ['null', 'null'], ['a number', '5'], ['a string', '"run"'], ['no type', '{}'], ['a type of the wrong kind', '{"type":["run"]}'],
    ['a type nobody handles', '{"type":"fly"}'], ['a type every object has', '{"type":"constructor"}'], ['a type named __proto__', '{"type":"__proto__"}'],
    ['a missing field', '{"type":"shop_buy"}'], ['a field of the wrong kind', '{"type":"shop_buy","itemId":5}'],
    ['an object for a name', '{"type":"view_player","username":{"a":1}}'], ['an endless number', '{"type":"shop_sell","itemId":"herb","quantity":1e999}'],
    ['part of an item', '{"type":"shop_sell","itemId":"herb","quantity":1.5}'], ['an id every object has', '{"type":"shop_buy","itemId":"toString"}'],
    ['a move to nowhere', '{"type":"move"}'], ['half a position', '{"type":"move","col":1}'],
    ['a line that is null', '{"type":"shop_sell_many","lines":[null]}'], ['a preference of the wrong kind', '{"type":"set_chat_preferences","sendChannel":"zone","dmTarget":{}}'],
    ['an ack left in a strange way', '{"type":"ack_cutscene","cutsceneId":"a","at":1,"left":"no"}'],
    ['an ack without its time', '{"type":"ack_cutscene","cutsceneId":"a"}'], ['a cutscene id every object has', '{"type":"request_cutscene","cutsceneId":"constructor"}'],
    ['a lore id every object has', '{"type":"request_lore","loreId":"constructor"}'], ['a lore request without its id', '{"type":"request_lore"}'],
    ['a huge name', JSON.stringify({ type: 'view_player', username: 'x'.repeat(501) })], ['a huge message', JSON.stringify({ type: 'send_chat', channelType: 'zone', channelId: '', text: 'x'.repeat(10_001) })],
    ['a huge list', JSON.stringify({ type: 'set_action_order', actionOrder: Array(33).fill('a') })],
  ])('refuses %s', (_name, raw) => {
    expect(send(raw)).toEqual({ ok: false, reply: { type: 'error', code: 'invalid_message', message: INVALID_MESSAGE_REFUSAL } });
    expect(intake.malformedCount('mira')).toBe(1);
  });

  it.each(['http://push.example.com/a', 'https://127.0.0.1/a', 'https://localhost/a', 'https://2130706433/a', 'https://[::1]/a', 'https://localhost./a', 'https://push.localhost/a',
    'https://metadata.google.internal/a', 'https://printer.local/a', 'nonsense'])(
    'refuses the push address %s', (endpoint) => {
      expect(clientMessageProblem({ type: 'register_push_subscription', subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } })).not.toBeNull();
    });

  it('refuses what isn\'t JSON', () => {
    expect(send('{oops')).toMatchObject({ ok: false, reply: { code: 'invalid_message' } });
  });

  it('answers once a second and logs once a minute, however much bad input comes', () => {
    const replies = Array.from({ length: 50 }, () => send('{oops')).filter(r => !r.ok && r.reply);
    expect(replies).toHaveLength(1);
    expect(logged).toHaveLength(1);
    now += 1_000;
    expect(send('{oops')).toHaveProperty('reply');
    now += 60_000;
    send('{oops');
    expect(logged).toHaveLength(2);
    expect(logged[1]).toContain('52 so far');
  });

  it('keeps line breaks in bad input out of the log', () => {
    send(JSON.stringify({ type: 'x\n[Auth] fake line' }));
    expect(logged[0]).not.toContain('\n');
  });
});

describe('message limits', () => {
  it('lets the game open in many tabs at once', () => {
    const opening = ['request_state', 'request_codex', 'request_bestiary', 'sync_chat', 'request_guild_leaderboard', 'mark_all_notifications_read'];
    for (let tab = 0; tab < 20; tab++) {
      const other = intake.connect('mira');
      for (const type of opening) expect(send({ type }, other).ok).toBe(true);
      expect(send({ type: 'combat_view', visible: true }, other).ok).toBe(true);
      expect(send({ type: 'presence', visible: true }, other).ok).toBe(true);
    }
  });

  it('lets a shopper buy 99 of something several times over, and tap quickly', () => {
    expect(accepted(99 * 4, { type: 'shop_buy', itemId: 'herb' })).toBe(99 * 4);
    for (let tap = 0; tap < 60; tap++) {
      expect(send({ type: 'equip_item', itemId: 'sword' }).ok).toBe(true);
      now += 80;
    }
  });

  it('lets a player give many kinds of item in one go', () => {
    const kinds = Array.from({ length: 150 }, (_, i) => ({ type: 'send_gift', targetUsername: 'oskar', itemId: `item-${i}`, quantity: 1 }));
    expect(kinds.filter(gift => !send(gift).ok)).toEqual([]);
  });

  it('refuses one type past its own limit, says so, and leaves the others alone', () => {
    expect(accepted(200, { type: 'equip_item', itemId: 'sword' })).toBe(DEFAULT_BUDGET.burst);
    expect(send({ type: 'run' }).ok).toBe(true);
    const fresh = intake.connect('mira');
    expect(send({ type: 'equip_item', itemId: 'sword' }, fresh)).toEqual({
      ok: false, reply: { type: 'error', code: 'rate_limited', message: TOO_FAST_REFUSAL },
    });
  });

  it('refills with time', () => {
    accepted(200, { type: 'equip_item', itemId: 'sword' });
    now += 1_000;
    expect(accepted(200, { type: 'equip_item', itemId: 'sword' })).toBe(DEFAULT_BUDGET.perSecond);
  });

  it('shares limits between tabs of one player, not between players', () => {
    accepted(200, { type: 'equip_item', itemId: 'sword' });
    expect(send({ type: 'equip_item', itemId: 'sword' }, intake.connect('mira')).ok).toBe(false);
    expect(send({ type: 'equip_item', itemId: 'sword' }, intake.connect('oskar')).ok).toBe(true);
  });

  it('caps every type together, bad messages included', () => {
    for (let i = 0; i < OVERALL_BUDGET.burst; i++) send('{oops');
    expect(send({ type: 'run' }).ok).toBe(false);
  });

  it('says nothing about requests the page makes on its own', () => {
    const results = Array.from({ length: 200 }, () => send({ type: 'request_codex' }));
    expect(results.some(r => !r.ok)).toBe(true);
    expect(results.some(r => !r.ok && r.reply)).toBe(false);
  });

  it('closes a socket that never stops, but not the player\'s others', () => {
    const results = Array.from({ length: 2_000 }, () => send({ type: 'run' }));
    expect(results.some(r => !r.ok && r.close)).toBe(true);
    now += 30_000;
    expect(send({ type: 'run' }, intake.connect('mira')).ok).toBe(true);
  });

  it('does not close a socket for refusals spread over time', () => {
    for (let i = 0; i < 2_000; i++) {
      expect(send('{oops')).not.toHaveProperty('close');
      now += 100;
    }
  });

  it('forgets players once their limits are full again', () => {
    const limits = new WsRateLimiter(() => now);
    for (let i = 0; i < 100; i++) {
      limits.takeAny(`p${i}`);
      limits.takeOfType(`p${i}`, 'run');
    }
    expect(limits.keyCount).toBe(200);
    now += 120_000;
    limits.takeAny('last');
    expect(limits.keyCount).toBe(1);
  });
});
