import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameClient } from '../src/network/GameClient';

const RECONNECT_DELAY_MS = 2000;

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeSocket[] = [];

  readyState = FakeSocket.CONNECTING;
  closedByClient = false;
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
    this.closedByClient = true;
    this.readyState = FakeSocket.CLOSED;
  }

  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  /** The OS drops the socket while the app is suspended; the close event is only delivered later. */
  dieSilently(): void {
    this.readyState = FakeSocket.CLOSED;
  }

  deliverClose(): void {
    this.onclose?.({ code: 1006 });
  }

  receive(msg: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

/** The server writes to every socket it still holds for the player. */
function serverBroadcast(msg: Record<string, unknown>): void {
  for (const socket of FakeSocket.instances) {
    if (socket.readyState === FakeSocket.OPEN && !socket.closedByClient) socket.receive(msg);
  }
}

let visibility: DocumentVisibilityState = 'visible';
let client: GameClient | null = null;

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

function latest(): FakeSocket {
  return FakeSocket.instances[FakeSocket.instances.length - 1];
}

function openSockets(): FakeSocket[] {
  return FakeSocket.instances.filter(s => s.readyState === FakeSocket.OPEN && !s.closedByClient);
}

/** Background the app, let the OS kill the socket, resume, then let the late close event arrive. */
function suspendAndResume(): void {
  setVisibility('hidden');
  for (const socket of openSockets()) socket.dieSilently();
  setVisibility('visible');
  for (const socket of FakeSocket.instances.filter(s => s.readyState === FakeSocket.CONNECTING)) socket.open();
  for (const socket of FakeSocket.instances.filter(s => s.readyState === FakeSocket.CLOSED && !s.closedByClient)) {
    socket.closedByClient = true;
    socket.deliverClose();
  }
  vi.advanceTimersByTime(RECONNECT_DELAY_MS);
  for (const socket of FakeSocket.instances.filter(s => s.readyState === FakeSocket.CONNECTING)) socket.open();
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
  visibility = 'visible';
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  client?.destroy();
  client = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GameClient reconnect on resume', () => {
  it('logs one combat batch once after the phone backgrounds and resumes many times', () => {
    client = new GameClient();
    void client.connect();
    latest().open();
    const combatCalls: unknown[] = [];
    client.onCombat(msg => combatCalls.push(msg));

    for (let i = 0; i < 6; i++) suspendAndResume();
    serverBroadcast({ type: 'combat', battleId: 7, events: [], log: ['A hits B for 42 physical damage'] });

    expect(client.combatLog.entries.map(e => e.text)).toEqual(['A hits B for 42 physical damage']);
    expect(openSockets()).toHaveLength(1);
    expect(combatCalls).toHaveLength(1);
  });

  it('ignores a replaced socket that still delivers messages', () => {
    client = new GameClient();
    void client.connect();
    const first = latest();
    first.open();
    first.readyState = FakeSocket.CLOSING;
    setVisibility('visible');
    const second = latest();
    expect(second).not.toBe(first);
    expect(first.onmessage).toBeNull();
    second.open();

    first.receive({ type: 'combat', battleId: 7, events: [], log: ['stale'] });
    first.deliverClose();
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);

    expect(client.combatLog.entries).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it('does not start a second socket while one is still connecting', () => {
    client = new GameClient();
    void client.connect();
    latest().open();
    latest().dieSilently();
    latest().deliverClose();
    vi.advanceTimersByTime(RECONNECT_DELAY_MS);
    const connecting = latest();
    expect(connecting.readyState).toBe(FakeSocket.CONNECTING);

    setVisibility('visible');

    expect(latest()).toBe(connecting);
  });
});
