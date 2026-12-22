import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayLedger } from '@idle-party-rpg/shared';
import { GameClient } from '../src/network/GameClient';

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeSocket[] = [];

  readyState = FakeSocket.CONNECTING;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.readyState = FakeSocket.CLOSED;
  }

  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  receive(msg: unknown): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  ofType(type: string): Record<string, unknown>[] {
    return this.sent.filter(m => m.type === type);
  }
}

let visibility: DocumentVisibilityState = 'visible';
let client: GameClient | null = null;

function connect(): FakeSocket {
  client = new GameClient();
  void client.connect();
  const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
  socket.open();
  return socket;
}

function reconnect(first: FakeSocket): FakeSocket {
  first.readyState = FakeSocket.CLOSED;
  const second = new FakeSocket('reconnect');
  (client as unknown as { ws: FakeSocket }).ws = second;
  second.onopen = first.onopen;
  second.onmessage = first.onmessage;
  second.open();
  return second;
}

function state(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'state',
    username: 'me',
    serverVersion: 'v1',
    combatLog: [],
    character: { level: 3, mastery: { discovered: 2, mastered: 0, version: 7, recent: [] } },
    social: {},
    ...extra,
  };
}

const SHOWING = { id: 'quiet', at: 100 };
const ACK = { type: 'ack_cutscene', cutsceneId: 'quiet', at: 100 };

describe('GameClient cutscenes', () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    sessionStorage.clear();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });
  afterEach(() => {
    client?.destroy();
    client = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends an unconfirmed ack again after a lost connection, until it is confirmed', () => {
    const first = connect();
    first.readyState = FakeSocket.CLOSED;
    client!.ackCutscene(SHOWING);
    expect(first.ofType('ack_cutscene')).toEqual([]);
    const second = reconnect(first);
    expect(second.ofType('ack_cutscene')).toEqual([ACK]);
    second.receive({ type: 'cutscene_watched', cutsceneId: 'quiet', at: 100 });
    expect(reconnect(second).ofType('ack_cutscene')).toEqual([]);
    expect(client!.isCutsceneAcked(SHOWING)).toBe(true);
  });

  it('keeps it through a reload', () => {
    const socket = connect();
    socket.readyState = FakeSocket.CLOSED;
    client!.ackCutscene(SHOWING);
    client!.destroy();
    expect(connect().ofType('ack_cutscene')).toEqual([ACK]);
    expect(client!.isCutsceneAcked(SHOWING)).toBe(true);
    expect(client!.isCutsceneAcked({ ...SHOWING, at: 101 })).toBe(false);
  });

  it('answers a state that still names a finished scene', () => {
    const socket = connect();
    client!.ackCutscene(SHOWING);
    socket.receive(state({ cutscenes: { next: SHOWING } }));
    expect(socket.ofType('ack_cutscene')).toEqual([ACK, ACK]);
    socket.receive(state({ cutscenes: { next: { ...SHOWING, at: 101 } } }));
    expect(socket.ofType('ack_cutscene')).toHaveLength(2);
  });

  it('acks the away recap again when a state still has it', () => {
    const socket = connect();
    const awayRecap = { id: 'r1' } as AwayLedger;
    socket.receive(state({ awayRecap }));
    client!.sendAckRecap('r1');
    socket.receive(state({ awayRecap }));
    expect(socket.ofType('ack_recap')).toHaveLength(2);
    expect(client!.lastRecap).toBeNull();
  });

  it('passes on scenes and scenes finished elsewhere', () => {
    const socket = connect();
    const onScene = vi.fn();
    const onWatched = vi.fn();
    client!.onCutscene(onScene);
    client!.onCutsceneWatched(onWatched);
    socket.receive({ type: 'cutscene', cutsceneId: 'quiet', scene: null });
    socket.receive({ type: 'cutscene_watched', cutsceneId: 'quiet', at: 100 });
    expect(onScene).toHaveBeenCalledWith(expect.objectContaining({ cutsceneId: 'quiet', scene: null }));
    expect(onWatched).toHaveBeenCalledWith(SHOWING);
  });
});
