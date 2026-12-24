import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PlayerSaveData } from '../src/game/GameStateStore.js';
import { JsonFileStore } from '../src/game/JsonFileStore.js';
import { readCapped, serverAddress } from '../src/game/LinkedServer.js';

describe('the address of another server', () => {
  it('is https, or http on this machine', () => {
    for (const address of ['https://west.example', 'http://localhost:3001', 'http://127.0.0.1:3001']) expect(serverAddress(address)?.href, address).toBe(new URL(address).href);
    for (const address of ['http://west.example', 'ftp://west.example', 'west.example', '']) expect(serverAddress(address), address).toBeNull();
  });
});

describe('reading an answer', () => {
  it('stops once it is longer than allowed', async () => {
    expect((await readCapped(new Response('12345'), 5, 'West')).toString()).toBe('12345');
    await expect(readCapped(new Response('123456'), 5, 'West')).rejects.toThrow('West');
    expect((await readCapped(new Response(null), 5, 'West')).length).toBe(0);
  });
});

describe('getting a save onto the disk for certain', () => {
  it('works for a written save and fails without one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'flush-'));
    try {
      const store = new JsonFileStore(dir);
      const save = { username: 'ann', position: { col: 0, row: 0 } } as PlayerSaveData;
      await store.save(save);
      await store.flush('ann');
      expect(await store.load('ann')).toEqual(save);
      await expect(store.flush('bob')).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
