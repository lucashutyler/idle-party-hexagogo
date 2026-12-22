import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DungeonRecordBoard, DungeonRecordRow, ServerDungeonRecordsMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { DungeonRecordsPanel } from '../src/ui/DungeonRecordsPanel';

const row = (rank: number, value: number, ...names: string[]): DungeonRecordRow => ({
  rank, value, at: Date.UTC(2026, 0, 5), holders: names.map((username, i) => ({ username, className: 'Knight', level: 10 + i })),
});

function message(dungeonId = 'crypt', records?: DungeonRecordBoard['records']): ServerDungeonRecordsMessage {
  return {
    type: 'dungeon_records',
    dungeons: [{ id: 'crypt', name: 'Crypt <b>' }, { id: 'hall', name: 'Hall' }],
    board: {
      dungeonId,
      records: records ?? [
        { metric: 'fastest', rows: [row(1, 65_000, 'Ann', 'Bo'), row(2, 70_000, 'Cy')] },
        { metric: 'damage', rows: [row(1, 12_345, 'Bo')] },
      ],
    },
  };
}

function setup(online = true) {
  let onRecords: (m: ServerDungeonRecordsMessage) => void = () => {};
  let onError: (text: string, code?: string) => void = () => {};
  const stop = vi.fn();
  const client = {
    lastState: { username: 'Cy' },
    sendRequestDungeonRecords: vi.fn(() => online),
    onDungeonRecords: (l: typeof onRecords) => { onRecords = l; return stop; },
    onServerError: (l: typeof onError) => { onError = l; return stop; },
  };
  const root = document.createElement('div');
  document.body.appendChild(root);
  const onUserClick = vi.fn();
  const panel = new DungeonRecordsPanel(root, client as unknown as GameClient, onUserClick);
  return { client, root, panel, onUserClick, stop, reply: (m: ServerDungeonRecordsMessage) => onRecords(m), fail: (text: string, code: string) => onError(text, code) };
}

describe('DungeonRecordsPanel', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { vi.restoreAllMocks(); });

  it('shows each player\'s level beside a record, and marks your own row', () => {
    const { root, panel, reply } = setup();
    panel.show();
    expect(root.textContent).toContain('Loading');
    reply(message());
    const rows = [...root.querySelectorAll<HTMLElement>('.dungeon-record-row')];
    expect(rows[0].textContent).toContain('1m 5s');
    expect([...rows[0].querySelectorAll('.dungeon-record-level')].map(el => el.textContent)).toEqual(['Lv 10', 'Lv 11']);
    expect(rows.map(el => el.classList.contains('self'))).toEqual([false, true]);
    expect(root.querySelector('b')).toBeNull();
  });

  it('switches record without asking again, and asks for another dungeon', () => {
    const { client, root, panel, reply } = setup();
    panel.show('crypt');
    reply(message());
    root.querySelector<HTMLElement>('[data-metric="damage"]')!.click();
    expect(root.querySelector('.dungeon-record-value')!.textContent).toContain((12_345).toLocaleString());
    expect(client.sendRequestDungeonRecords).toHaveBeenCalledTimes(1);

    const pick = root.querySelector<HTMLSelectElement>('.dungeon-record-pick')!;
    pick.value = 'hall';
    pick.dispatchEvent(new Event('change', { bubbles: true }));
    expect(client.sendRequestDungeonRecords).toHaveBeenLastCalledWith('hall');
    reply(message('hall', [{ metric: 'fastest', rows: [] }]));
    expect(root.querySelector<HTMLSelectElement>('.dungeon-record-pick')!.value).toBe('hall');
    expect(root.textContent).toContain('Nobody has set this record yet');
  });

  it('opens a player from their name', () => {
    const { root, panel, reply, onUserClick } = setup();
    panel.show();
    reply(message());
    root.querySelector<HTMLElement>('.dungeon-record-player')!.click();
    expect(onUserClick).toHaveBeenCalledWith('Ann', expect.any(HTMLElement));
  });

  it('says what to do with no dungeon found, and lets a refusal be retried', () => {
    const { client, root, panel, reply, fail, stop } = setup();
    panel.show();
    reply({ type: 'dungeon_records', dungeons: [], board: null });
    expect(root.textContent).toContain('Find a dungeon entrance');
    fail('Not about this', 'guild_refused');
    expect(root.textContent).not.toContain('Not about this');
    fail('Wait a few seconds', 'dungeon_records_refused');
    root.querySelector<HTMLElement>('.dungeon-records-retry')!.click();
    expect(client.sendRequestDungeonRecords).toHaveBeenCalledTimes(2);
    panel.destroy();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('says so when offline', () => {
    const { root, panel } = setup(false);
    panel.show();
    expect(root.querySelector('.dungeon-records-retry')).not.toBeNull();
  });
});
