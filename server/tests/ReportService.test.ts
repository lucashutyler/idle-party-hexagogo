import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, PlayerReport } from '@idle-party-rpg/shared';
import { REPORT_ALREADY_OPEN, REPORT_LIMIT, REPORT_LIMIT_REFUSAL, REPORT_UNKNOWN_PLAYER, ReportService } from '../src/moderation/ReportService.js';
import { JsonReportStore } from '../src/moderation/ReportStore.js';

const line = (senderUsername: string, text: string, timestamp = 1): ChatMessage =>
  ({ id: text, channelType: 'global', channelId: 'global', senderUsername, text, timestamp });

describe('ReportService', () => {
  let now: number;
  let saved: PlayerReport[];
  let service: ReportService;
  const send = (reporter: string, target: string, history: ChatMessage[] = [], details = '') =>
    service.submit({ reporter, target, reason: 'spam', details, history });

  beforeEach(() => {
    now = 1_000_000;
    saved = [];
    service = new ReportService({ load: async () => saved, save: async r => { saved = structuredClone([...r]); } }, () => now);
  });

  it('stores only the target\'s latest messages', async () => {
    const history = [line('Mira', 'private'), ...Array.from({ length: 25 }, (_, i) => line('Oskar', `buy ${i}`))];
    expect(await send('Testy', 'Oskar', history, '  x\u202ey  ')).toBeNull();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ reporter: 'Testy', target: 'Oskar', reason: 'spam', details: 'xy' });
    expect(saved[0].messages.map(m => m.text)).toEqual(Array.from({ length: 20 }, (_, i) => `buy ${i + 5}`));
  });

  it('keeps the guild text it is given', async () => {
    await service.submit({ reporter: 'Testy', target: 'Oskar', reason: 'spam', details: '', history: [], guild: { name: 'Lanterns', motd: 'Hi' } });
    expect(saved[0].guild).toEqual({ name: 'Lanterns', motd: 'Hi' });
  });

  it('keeps one open report per pair, and takes another once it is decided', async () => {
    await send('Testy', 'Oskar');
    expect(await send('Testy', 'Oskar')).toBe(REPORT_ALREADY_OPEN);
    expect(await send('Mira', 'Oskar')).toBeNull();
    const first = service.list()[0];
    expect(await service.resolve(first.id, 'warned', 'Stop', 'boss')).toBe(true);
    expect(await service.resolve(first.id, 'dismissed', '', 'boss')).toBe(false);
    expect(service.list()[0].resolution).toEqual({ outcome: 'warned', note: 'Stop', by: 'boss', at: now });
    expect(service.openCount).toBe(1);
    expect(await send('Testy', 'Oskar')).toBeNull();
  });

  it('refuses reporting yourself, and too many in an hour', async () => {
    expect(await send('Testy', 'Testy')).toBe(REPORT_UNKNOWN_PLAYER);
    for (let i = 0; i < REPORT_LIMIT.limit; i++) expect(await send('Testy', `p${i}`)).toBeNull();
    expect(await send('Testy', 'last')).toBe(REPORT_LIMIT_REFUSAL);
    now += REPORT_LIMIT.windowMs + 1;
    expect(await send('Testy', 'last')).toBeNull();
  });

  it('drops decided reports after a year and never an open one', async () => {
    await send('Testy', 'Oskar');
    await send('Testy', 'Mira');
    await service.resolve(service.list()[0].id, 'dismissed', '', 'boss');
    now += 366 * 24 * 60 * 60_000;
    await send('Quill', 'Mira');
    await service.prune();
    expect(saved.map(r => `${r.reporter}>${r.target}`)).toEqual(['Testy>Mira', 'Quill>Mira']);
  });

  it('deletes old decided reports without waiting for a new one', async () => {
    await send('Testy', 'Oskar');
    await service.resolve(service.list()[0].id, 'dismissed', '', 'boss');
    now += 366 * 24 * 60 * 60_000;
    await service.load();
    expect(service.list()).toEqual([]);
    expect(saved).toEqual([]);
  });

  it('takes nothing for granted when a save fails', async () => {
    let broken = true;
    const flaky = new ReportService({ load: async () => [], save: async () => { if (broken) throw new Error('disk full'); } }, () => now);
    const report = () => flaky.submit({ reporter: 'Testy', target: 'Oskar', reason: 'spam', details: '', history: [] });
    for (let i = 0; i <= REPORT_LIMIT.limit; i++) await expect(report()).rejects.toThrow('disk full');
    expect(flaky.list()).toEqual([]);
    broken = false;
    expect(await report()).toBeNull();
    broken = true;
    const { id } = flaky.list()[0];
    await expect(flaky.resolve(id, 'warned', 'x', 'boss')).rejects.toThrow('disk full');
    expect(flaky.getOpen(id)).not.toBeNull();
  });

  it('survives a restart, and moves a damaged file aside', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'reports-'));
    try {
      const file = path.join(dir, 'moderation', 'reports.json');
      const first = new ReportService(new JsonReportStore(file));
      await first.submit({ reporter: 'Testy', target: 'Oskar', reason: 'name', details: '', history: [] });
      const second = new ReportService(new JsonReportStore(file));
      await second.load();
      expect(second.list()).toEqual(first.list());

      vi.spyOn(console, 'error').mockImplementation(() => {});
      await writeFile(file, '{oops');
      await second.load();
      expect(second.list()).toEqual([]);
      expect((await readdir(path.dirname(file))).some(f => f.startsWith('reports.json.unreadable-'))).toBe(true);
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
